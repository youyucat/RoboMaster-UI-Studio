include_guard(GLOBAL)

# rm_ui_add_firmware(<target> PROJECT <studio.json> [FRAME <name>] [BACKEND payload|raw])
# Link <target> into the host firmware, or build <target>_generate to export only.
function(rm_ui_add_firmware target)
    cmake_parse_arguments(PARSE_ARGV 1 RM_UI "" "PROJECT;FRAME;BACKEND" "")
    if(RM_UI_KEYWORDS_MISSING_VALUES OR RM_UI_UNPARSED_ARGUMENTS OR NOT DEFINED RM_UI_PROJECT)
        message(FATAL_ERROR "rm_ui_add_firmware requires PROJECT and accepts optional FRAME and BACKEND")
    endif()
    if(NOT DEFINED RM_UI_BACKEND)
        set(RM_UI_BACKEND payload)
    endif()
    if(NOT RM_UI_BACKEND STREQUAL "payload" AND NOT RM_UI_BACKEND STREQUAL "raw")
        message(FATAL_ERROR "rm_ui_add_firmware BACKEND must be payload or raw")
    endif()

    find_program(RM_UI_NODE_EXECUTABLE NAMES node nodejs NO_CMAKE_FIND_ROOT_PATH)
    if(NOT RM_UI_NODE_EXECUTABLE)
        message(FATAL_ERROR "Node.js is required to regenerate RoboMaster UI firmware")
    endif()

    get_filename_component(project_file "${RM_UI_PROJECT}" ABSOLUTE BASE_DIR "${CMAKE_CURRENT_SOURCE_DIR}")
    set(cli "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/generate-firmware.js")
    set(js "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/../js")
    set(output "${CMAKE_CURRENT_BINARY_DIR}/rm-ui/${target}")
    set(files
        "${output}/rm_ui_layout.c"
        "${output}/rm_ui_layout.h"
        "${output}/rm_ui_runtime.c"
        "${output}/rm_ui_runtime.h"
        "${output}/rm_ui_manifest.json"
        "${output}/README.md"
        "${output}/CMakeLists.txt"
    )
    set(private_dir "${CMAKE_CURRENT_BINARY_DIR}/CMakeFiles/rm-ui")
    # Track the original through CMake so Make never has to open its UTF-8 filename.
    set(project_input "${private_dir}/${target}.source.json")
    configure_file("${project_file}" "${project_input}" COPYONLY)
    set(frame_file)
    set(frame_option)
    if(DEFINED RM_UI_FRAME)
        # Windows Makefiles can corrupt non-ASCII command arguments.
        set(frame_file "${private_dir}/${target}.frame")
        file(GENERATE OUTPUT "${frame_file}" CONTENT "${RM_UI_FRAME}")
        set(frame_option "--frame-file=${frame_file}")
    endif()

    # Make generators also need a changed input when the export options change.
    set(options_file "${private_dir}/${target}.options")
    file(GENERATE OUTPUT "${options_file}" CONTENT "${project_file}\n${RM_UI_BACKEND}\n${frame_option}\n")
    add_custom_command(
        OUTPUT ${files}
        COMMAND "${RM_UI_NODE_EXECUTABLE}" "${cli}" "${project_input}"
                "--output=${output}" "--backend=${RM_UI_BACKEND}" ${frame_option}
        DEPENDS "${project_input}" "${options_file}" ${frame_file} "${cli}"
                "${js}/protocol.js" "${js}/font.js" "${js}/transform.js"
                "${js}/dynamic.js" "${js}/firmware-assets.js" "${js}/firmware.js"
        COMMENT "Generating RoboMaster UI firmware for ${target}"
        VERBATIM
    )
    add_custom_target(${target}_generate DEPENDS ${files})

    add_library(${target} STATIC "${output}/rm_ui_layout.c" "${output}/rm_ui_runtime.c")
    add_dependencies(${target} ${target}_generate)
    target_include_directories(${target} PUBLIC "${output}")
    target_compile_features(${target} PUBLIC c_std_11)
endfunction()
